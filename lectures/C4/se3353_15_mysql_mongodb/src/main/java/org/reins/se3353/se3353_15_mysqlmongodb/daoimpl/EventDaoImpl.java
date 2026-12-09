package org.reins.se3353.se3353_15_mysqlmongodb.daoimpl;

import org.reins.se3353.se3353_15_mysqlmongodb.dao.EventDao;
import org.reins.se3353.se3353_15_mysqlmongodb.entity.Event;
import org.reins.se3353.se3353_15_mysqlmongodb.repository.EventRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Repository;

import jakarta.persistence.*;

@Repository
public class EventDaoImpl implements EventDao {
        @Autowired
        private EventRepository eventRepository;


        @Override
        public Event findOne(Integer id) {
            return eventRepository.getOne(id);
        }
}

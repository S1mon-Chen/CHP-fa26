package org.reins.se3353.se3353_15_mysqlmongodb.serviceimpl;

import org.reins.se3353.se3353_15_mysqlmongodb.dao.EventDao;
import org.reins.se3353.se3353_15_mysqlmongodb.service.EventService;
import org.reins.se3353.se3353_15_mysqlmongodb.entity.Event;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class EventServiceImpl implements EventService {

    @Autowired
    private EventDao eventDao;

    @Override
    public Event findEventById(Integer id){
        return eventDao.findOne(id);
    }
}

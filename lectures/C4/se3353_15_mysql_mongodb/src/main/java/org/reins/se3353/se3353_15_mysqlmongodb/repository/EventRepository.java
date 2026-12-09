package org.reins.se3353.se3353_15_mysqlmongodb.repository;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Event;
import org.springframework.data.jpa.repository.JpaRepository;

public interface EventRepository extends JpaRepository<Event, Integer>{

}

